import {
  Controller,
  Delete,
  HttpCode,
  Param,
  Put,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Request } from 'express';
import {
  CurrentActor,
  AuthActor,
} from '../../common/http/current-actor.decorator';
import { reply } from '../../common/http/api-error';
import { ImagesService } from './images.service';
import { ImageUploadGuard, UploadTarget } from './image-upload.guard';

const imageUpload = () =>
  FileInterceptor('file', {
    limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 0 },
  });

function requestAbortSignal(req: Request): AbortSignal {
  const controller = new AbortController();
  const abort = () => controller.abort();
  req.once('aborted', abort);
  req.res?.once('close', () => {
    if (!req.res?.writableEnded) controller.abort();
  });
  return controller.signal;
}

@Controller()
export class ImagesController {
  constructor(private readonly images: ImagesService) {}

  @Put('customer/avatar')
  @UploadTarget('avatar')
  @UseGuards(ImageUploadGuard)
  @UseInterceptors(imageUpload())
  async avatar(
    @CurrentActor() actor: AuthActor,
    @Req() req: Request,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    return reply(
      await this.images.upload(
        actor,
        'avatar',
        file?.buffer,
        undefined,
        requestAbortSignal(req),
      ),
    );
  }

  @Delete('customer/avatar')
  @HttpCode(200)
  async removeAvatar(@CurrentActor() actor: AuthActor) {
    await this.images.deleteCustomerAvatar(actor);
    return reply(null, 'Avatar removed.');
  }

  @Put('restaurant/profile/image')
  @UploadTarget('restaurant')
  @UseGuards(ImageUploadGuard)
  @UseInterceptors(imageUpload())
  async restaurant(
    @CurrentActor() actor: AuthActor,
    @Req() req: Request,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    return reply(
      await this.images.upload(
        actor,
        'restaurant',
        file?.buffer,
        undefined,
        requestAbortSignal(req),
      ),
    );
  }

  @Put('restaurant/products/:prod_id/image')
  @UploadTarget('product')
  @UseGuards(ImageUploadGuard)
  @UseInterceptors(imageUpload())
  async product(
    @CurrentActor() actor: AuthActor,
    @Param('prod_id') id: string,
    @Req() req: Request,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    return reply(
      await this.images.upload(
        actor,
        'product',
        file?.buffer,
        id,
        requestAbortSignal(req),
      ),
    );
  }

  @Put('restaurant/offers/:offer_id/image')
  @UploadTarget('offer')
  @UseGuards(ImageUploadGuard)
  @UseInterceptors(imageUpload())
  async offer(
    @CurrentActor() actor: AuthActor,
    @Param('offer_id') id: string,
    @Req() req: Request,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    return reply(
      await this.images.upload(
        actor,
        'offer',
        file?.buffer,
        id,
        requestAbortSignal(req),
      ),
    );
  }
}
